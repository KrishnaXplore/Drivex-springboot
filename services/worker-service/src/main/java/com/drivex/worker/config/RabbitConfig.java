package com.drivex.worker.config;

import org.springframework.amqp.core.Binding;
import org.springframework.amqp.core.BindingBuilder;
import org.springframework.amqp.core.Queue;
import org.springframework.amqp.core.QueueBuilder;
import org.springframework.amqp.core.TopicExchange;
import org.springframework.amqp.support.converter.Jackson2JsonMessageConverter;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

@Configuration
public class RabbitConfig {

    public static final String MAIN_EXCHANGE = "storage.events";
    public static final String DLX_EXCHANGE = "storage.events.dlx";
    public static final String MAIN_QUEUE = "file.processing.queue";
    public static final String DL_QUEUE = "file.processing.dlq";

    @Bean
    public TopicExchange storageEventsExchange() {
        return new TopicExchange(MAIN_EXCHANGE, true, false);
    }

    @Bean
    public TopicExchange deadLetterExchange() {
        return new TopicExchange(DLX_EXCHANGE, true, false);
    }

    @Bean
    public Queue deadLetterQueue() {
        return QueueBuilder.durable(DL_QUEUE).build();
    }

    @Bean
    public Queue mainQueue() {
        return QueueBuilder.durable(MAIN_QUEUE)
                .withArgument("x-dead-letter-exchange", DLX_EXCHANGE)
                .withArgument("x-dead-letter-routing-key", "file.failed")
                .build();
    }

    @Bean
    public Binding dlqBinding(Queue deadLetterQueue, TopicExchange deadLetterExchange) {
        return BindingBuilder.bind(deadLetterQueue).to(deadLetterExchange).with("#");
    }

    @Bean
    public Binding fileUploadedBinding(Queue mainQueue, TopicExchange storageEventsExchange) {
        return BindingBuilder.bind(mainQueue).to(storageEventsExchange).with("file.uploaded");
    }

    @Bean
    public Binding folderDeletedBinding(Queue mainQueue, TopicExchange storageEventsExchange) {
        return BindingBuilder.bind(mainQueue).to(storageEventsExchange).with("folder.deleted");
    }

    @Bean
    public Jackson2JsonMessageConverter jackson2JsonMessageConverter() {
        return new Jackson2JsonMessageConverter();
    }
}
